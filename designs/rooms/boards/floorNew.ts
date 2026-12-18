/** New floor (= a team): a modal from «+» next to FLOORS. Name, icon, members, and the rooms it starts with. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string, size: 14 | 16 | 20 = 16) => ctx.fns.w.icon({ name: n, size });
    const chip = (k: string, t: string, c: string, n: string) => `<span class="rm-chip" ${id("member." + k)}><span class="rm-ava xs" style="background:${c}">${t}</span>${n} ${I("x", 14)}</span>`;
    const room = (k: string, on: boolean, icon: string, n: string) => `<div class="rm-dim" ${id("start." + k)}>${on ? "☑" : "☐"} ${I(icon, 14)} ${n}</div>`;
    const modal = `<b style="font-size:15px" ${id("form.title")}>New floor</b>
<div class="rm-dim">A floor is a team: its rooms, its people, its calendar.</div>
<div class="rm-field" ${id("name")}><span class="rm-dim">Name</span><div class="rm-input" style="margin:0;color:#e8eaed">Research</div></div>
<div class="rm-field" ${id("members")}><span class="rm-dim">Members</span><div class="rm-chips">${chip("nr", "NR", "#5865f2", "Nikolai")}${chip("mk", "MK", "#c0392b", "Maria")}${chip("do", "DO", "#8e44ad", "Dmitry")}<span class="rm-dim">+ add by name or email</span></div></div>
<div class="rm-field" ${id("start")}><span class="rm-dim">Start with rooms</span>${room("daily", true, "sun-horizon", "Daily — shared")}${room("personal", true, "user", "A personal room for each member")}${room("lounge", false, "coffee", "Lounge")}</div>
<div class="rm-ctrl" style="justify-content:flex-end"><span class="rm-btn" ${id("cancel")}>Cancel</span><span class="rm-btn pri" ${id("save")}>Create floor</span></div>`;
    return d.parts.shell({ title: "New floor", active: "floor.new", body: `<div class="rm-dim">Opened from «+» next to FLOORS in the sidebar.</div>`, modal });
}
