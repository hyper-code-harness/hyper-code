/** Sidebar collapsed to a rail: only what is active now — live meetings (red), then rooms where someone sits, with faces; the rest is behind «…». */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const body = d.parts.plan({});
    return d.parts.shell({ title: `${ctx.fns.w.icon({ name: "buildings" })} Building — sidebar collapsed`, active: "building", collapsed: true, body });
}
