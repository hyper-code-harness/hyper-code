/** Schedule: book time in a room — mine, an existing one, or a temporary room created for this meeting. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const f = (k: string, label: string, inner: string) => `<div class="rm-field" ${id(k)}><span class="rm-dim">${label}</span>${inner}</div>`;
    const form = `<div class="rm-center" style="width:440px">
<b ${id("form.title")}>Schedule a meeting</b>
${f("name", "Title", `<div class="rm-input" style="margin:0">Demo for lapop</div>`)}
${f("when", "When", `<div class="rm-input" style="margin:0">Thu Dec 12 · 14:00 – 14:45</div>`)}
${f("where", "Where", `<div class="rm-seg"><span class="rm-btn" ${id("where.mine")}><i class='w-icon ph ph-house' aria-hidden='true'></i> My room</span><span class="rm-btn" ${id("where.room")}><i class='w-icon ph ph-speaker-high' aria-hidden='true'></i> Room…</span><span class="rm-btn sel" ${id("where.tmp")}><i class='w-icon ph ph-hourglass-medium' aria-hidden='true'></i> Temporary</span></div>`)}
${f("who", "Invite", `<div class="rm-input" style="margin:0">Anna, Ivan, guest@lapop.pt</div>`)}
${f("opts", "Options", `<div class="rm-dim"><i class='w-icon ph ph-check-square' aria-hidden='true'></i> Guests without an account via link · <i class='w-icon ph ph-check-square' aria-hidden='true'></i> Recording and transcript · <i class='w-icon ph ph-square' aria-hidden='true'></i> Lobby (I let people in)</div>`)}
<div class="rm-ctrl" style="justify-content:flex-end"><span class="rm-btn" ${id("cancel")}>Cancel</span><span class="rm-btn pri" ${id("save")}>Create and send</span></div>
</div>`;
    return d.parts.shell({ title: "<i class='w-icon ph ph-calendar-blank' aria-hidden='true'></i> Calendar — new meeting", active: "calendar", body: form });
}
