/** Login: pluggable auth — hypermesh, Google, or a guest by invite link. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const id = (s: string) => `data-widget-id="${d.id}.${s}"`;
    const body = `<div class="rm-app"><div class="rm-center">
<h2 ${id("title")} style="margin:0">Hyper Rooms</h2>
<div class="rm-dim" ${id("hint")}>Sign in to get to your rooms</div>
<div class="rm-btn pri" ${id("auth.mesh")}>Sign in with hypermesh</div>
<div class="rm-btn" ${id("auth.google")}>Sign in with Google</div>
<div class="rm-dim" style="text-align:center">or</div>
<div class="rm-input" ${id("invite")}>Paste an invite link…</div>
</div></div>`;
    return d.board({ title: "Sign in", body });
}
