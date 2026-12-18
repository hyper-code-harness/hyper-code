/** Floor: the rooms of one floor (team) as a plan — who sits where, one click to walk in. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const ic = (name: string) => ctx.fns.w.icon({ name });
    const ava = (t: string, c: string) => `<span class="rm-ava" style="background:${c}">${t}</span>`;
    const rooms: Array<[string, string, string, Array<[string, string]>, string]> = [
        ["mine", "Nikolai's room", "rocket-launch", [["NR", "#5865f2"], ["AS", "#e67e22"]], "personal · door open"],
        ["daily", "Daily", "sun-horizon", [["IV", "#16a085"], ["MK", "#c0392b"], ["DO", "#8e44ad"]], "on for 12 min"],
        ["design", "Design", "paint-brush", [], "free · «Review» at 15:00"],
        ["ivan", "Ivan's room", "planet", [], "Ivan is in «Daily» now"],
    ];
    const cards = `<div class="rm-cards">` + rooms.map(([k, l, icon, p, s]) =>
        `<div class="rm-card" ${id("card." + k)}><b class="rm-ic">${ic(icon)} ${l}</b><div class="rm-faces">${p.map(([t, c]) => ava(t, c)).join("") || '<span class="rm-dim">nobody</span>'}</div><span class="rm-dim">${s}</span><div class="rm-btn ${p.length ? "pri" : ""}" ${id("join." + k)}>${p.length ? "Join" : "Take"}</div></div>`).join("") + `</div>`;
    const members = `<div class="rm-dim" ${id("members")}>6 people on this floor · 5 online</div>`;
    return d.parts.shell({ title: `${ic("buildings")} Floor «Engineering»`, body: members + cards });
}
