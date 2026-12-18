/** My room: the same dark meeting as everywhere — I sit here all day; the right panel is today's agenda, a guest knocks from the lobby. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string) => ctx.fns.w.icon({ name: n, size: 16 });
    const t = d.parts.tile;
    const stage = `<div class="mt-stage two">` + t({ key: "nr", name: "Nikolai", colour: "#5865f2", state: "talk", video: true })
        + t({ key: "as", name: "Anna · dropped in to work", colour: "#e67e22", state: "muted" }) + `</div>`;
    const knock = `<div class="mt-knock" ${id("knock")}>${I("door-open")}<div><b>Guest (lapop)</b> is waiting in the lobby<div class="mt-dim">«Demo lapop» starts in 3 min</div></div>`
        + `<span class="mt-mini" ${id("knock.wait")}>Let wait</span><span class="mt-mini pri" ${id("knock.admit")}>Admit</span></div>`;
    const ava = (t: string, c: string) => `<span class="rm-ava xs" style="background:${c}">${t}</span>`;
    const ev = (k: string, cls: string, time: string, title: string, icon: string, where: string, live = "") =>
        `<div class="mt-ev ${cls}" ${id("agenda." + k)}><span class="mt-dim">${live ? '<i class="rm-live"></i><b class="mt-livet">LIVE</b> · ' : ""}${time}</span><b>${title}</b><span class="mt-dim">${I(icon)} ${where}</span>${live}</div>`;
    const panel = `<div class="mt-ph"><b>Today · Thu Dec 12</b>${ctx.fns.w.icon({ name: "x" })}</div>`
        + ev("sync", "past", "11:00–11:30", "Sync with Ivan", "rocket-launch", "here, in my room")
        + ev("demo", "tmp now", "14:00–14:45", "Demo lapop", "hourglass-medium", "guests come here", `<span class="mt-evp" ${id("agenda.demo.people")}><span class="rm-stack">${ava("GL", "#8e44ad")}${ava("MK", "#c0392b")}</span> 2 waiting in the lobby</span>`)
        + ev("daily", "", "16:00–16:15", "Daily", "sun-horizon", "room «Daily» — go")
        + ev("patient", "tmp", "17:30–18:00", "Visit: Ivanova", "hourglass-medium", "temporary room, recording on")
        + `<div class="mt-input" ${id("schedule")} style="justify-content:center;color:#8ab4f8">+ Schedule</div>`;
    return d.board({ title: "My room — Nikolai's room", body: d.parts.meet({ stage, panel, overlay: knock, title: "Nikolai's room", people: 2, on: ["noise", "info"], rooms: "collapsed",
        caption: "Your own room is an ordinary call that stays open all day. The right panel here is today's agenda (the calendar icon toggles it); people drop in without asking, guests of a scheduled meeting knock from the lobby." }) });
}
