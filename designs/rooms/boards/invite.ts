/** Invite: a guest opens a link — no account, just a name. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const body = `<div class="rm-app"><div class="rm-center">
<div class="rm-dim" ${id("from")}>Nikolai invites you to</div>
<h2 style="margin:0" ${id("room")}><i class='w-icon ph ph-speaker-high' aria-hidden='true'></i> Daily · Health Samurai</h2>
<div class="rm-preview" ${id("preview")}>Camera preview</div>
<div class="rm-input" ${id("name")}>Your name</div>
<div class="rm-btn pri" ${id("enter")} style="text-align:center">Join as guest</div>
<div class="rm-dim" ${id("expires")}>Link is valid for 24 hours</div>
</div></div>`;
    return d.board({ title: "Invite (guest)", body });
}
