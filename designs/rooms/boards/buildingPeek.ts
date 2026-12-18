/** Building — look inside + sit down. A free chair is a join button: hover highlights it, click sits you there and joins the call.
 * Look inside: a click on a room opens a small live view next to it (who is there, who talks, last chat line) with Join / Listen in. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    return d.parts.shell({ title: `${ctx.fns.w.icon({ name: "buildings" })} Building — look inside «Daily»`, active: "building", body: d.parts.plan({ peek: "dev.daily", sit: "dev.daily" }) });
}
