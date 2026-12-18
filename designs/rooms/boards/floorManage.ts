/** Floor settings: members with roles, rooms (drag to reorder, icon, kind), archive. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string, size: 14 | 16 = 16) => ctx.fns.w.icon({ name: n, size });
    const ava = (t: string, c: string) => `<span class="rm-ava" style="background:${c}">${t}</span>`;
    const members: Array<[string, string, string, string, string]> = [["nr", "NR", "#5865f2", "Nikolai", "Owner"], ["as", "AS", "#e67e22", "Anna", "Member"], ["iv", "IV", "#16a085", "Ivan", "Member"], ["mk", "MK", "#c0392b", "Maria", "Member"], ["do", "DO", "#8e44ad", "Dmitry", "Guest"]];
    const rooms: Array<[string, string, string, string, string]> = [["mine", "rocket-launch", "Nikolai's room", "Personal", "Nikolai"], ["daily", "sun-horizon", "Daily", "Shared", "floor"], ["design", "paint-brush", "Design", "Shared", "floor"], ["ivan", "planet", "Ivan's room", "Personal", "Ivan"]];
    const left = `<b>Members · 5</b><table class="rm-table" ${id("members")}>` + members.map(([k, t, c, n, r]) => `<tr ${id("m." + k)}><td>${ava(t, c)}</td><td>${n}</td><td class="r"><span class="rm-tag">${r}</span> ${I("dots-three-vertical", 14)}</td></tr>`).join("")
        + `</table><span class="rm-btn" ${id("invite")}>${I("user-plus")} Invite</span>`;
    const right = `<b>Rooms · 4</b><table class="rm-table" ${id("rooms")}>` + rooms.map(([k, i, n, kind, who]) => `<tr ${id("r." + k)}><td>${I("dots-six-vertical", 14)}</td><td>${I(i)}</td><td>${n}</td><td class="r"><span class="rm-tag">${kind}</span> ${who === "floor" ? "" : who}</td><td class="r">${I("pencil-simple", 14)}</td></tr>`).join("")
        + `</table><span class="rm-btn" ${id("addRoom")}>${I("plus")} Room</span>`;
    const body = `<div class="rm-cols2" style="gap:24px"><div class="rm-fcol">${left}</div><div class="rm-fcol">${right}</div></div>`
        + `<div class="rm-ctrl" style="justify-content:space-between;margin-top:auto"><span class="rm-dim">Name «Engineering» · icon ${I("code", 14)} · created by Nikolai</span><span class="rm-btn" ${id("archive")}>${I("archive")} Archive floor</span></div>`;
    return d.parts.shell({ title: "Floor «Engineering» — settings", active: "floor.dev", body });
}
