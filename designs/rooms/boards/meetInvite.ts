/** Invite from a room: «Invite» (bottom bar or People) → a magic link for a guest — into the room now or to a scheduled meeting; copy or send. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const I = (n: string, size: 14 | 16 = 16) => ctx.fns.w.icon({ name: n, size });
    const t = d.parts.tile;
    const stage = `<div class="mt-stage">` + t({ key: "nr", name: "Nikolai", colour: "#5865f2", state: "talk" }) + t({ key: "as", name: "Anna", colour: "#e67e22", state: "muted" })
        + t({ key: "iv", name: "Ivan", colour: "#16a085" }) + t({ key: "mk", name: "Maria", colour: "#c0392b", state: "muted" }) + `</div>`;
    const seg = (k: string, on: boolean, icon: string, label: string) => `<span class="iv-seg${on ? " on" : ""}" ${id("for." + k)}>${I(icon, 14)} ${label}</span>`;
    const dialog = `<div class="iv-dlg" ${id("dialog")}>
<div class="mt-ph"><b>Invite a guest</b>${I("x")}</div>
<div class="iv-segs">${seg("now", false, "door-open", "Into Daily now")}${seg("meeting", true, "calendar-blank", "To a meeting")}</div>
<div class="iv-ev" ${id("meeting")}>${I("hourglass-medium")}<div><b>Demo lapop</b><span class="mt-dim">Thu Dec 12 · 14:00–14:45 · temporary room</span></div><span class="mt-mini" ${id("meeting.change")}>Change</span></div>
<div class="iv-link" ${id("link")}>${I("link")}<span>rooms.hs/j/<b>k7f-29q-demo</b></span><span class="mt-mini pri" ${id("link.copy")}>${I("copy", 14)} Copy</span></div>
<div class="iv-opts" ${id("options")}>
<span ${id("opt.lobby")}>${I("check-square", 14)} Wait in the lobby — I admit</span>
<span ${id("opt.expire")}>${I("clock", 14)} Works 1 h before → end of meeting</span>
<span ${id("opt.once")}>${I("square", 14)} One person only</span>
<span ${id("opt.rec")}>${I("check-square", 14)} Tell the guest the call is recorded</span></div>
<div class="iv-send" ${id("send")}><div class="mt-input" style="margin:0;flex:1">guest@lapop.pt</div><span class="mt-mini pri" ${id("send.email")}>${I("paper-plane-right", 14)} Send</span></div>
<div class="iv-via">${I("telegram-logo")} ${I("whatsapp-logo")} ${I("slack-logo")} ${I("qr-code")}<span class="mt-dim">share via…</span></div>
<div class="mt-dim" ${id("note")}>The guest opens the link → name + camera check (screen 20) → lobby → you get «Guest wants to join» with Admit.</div></div>`;
    return d.board({ title: "Meeting — invite a guest (magic link)", body: d.parts.meet({ stage, overlay: dialog, on: ["noise", "invite"],
        caption: "«Into Daily now» — link to this room, valid 24 h by default. «To a meeting» — link bound to a calendar event: opens the lobby shortly before it starts, dies when it ends. Links can be revoked from Meeting details." }) });
}
