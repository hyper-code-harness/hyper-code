/** Building: the space as a game-like map — floors two per row, rooms with a group table, people as avatars at their seats. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    return d.parts.shell({ title: `${ctx.fns.w.icon({ name: "buildings" })} Building`, active: "building", body: d.parts.plan({}) });
}
