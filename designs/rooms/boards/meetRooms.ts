/** Meeting with the rooms sidebar open: switch room without leaving, see who sits where. `[` or the sidebar icon collapses it to a rail. */
export default function (ctx: Context, d: types.wireframer.Scope): string {
    const t = d.parts.tile;
    const stage = `<div class="mt-stage">` + t({ key: "nr", name: "Nikolai", colour: "#5865f2", state: "talk" }) + t({ key: "as", name: "Anna", colour: "#e67e22", state: "muted" })
        + t({ key: "iv", name: "Ivan", colour: "#16a085" }) + t({ key: "lp", name: "Guest (lapop)", colour: "#8e44ad", state: "muted" }) + `</div>`;
    return d.board({ title: "Meeting — rooms sidebar open", body: d.parts.meet({ stage, rooms: "open", on: ["noise"], caption: "Sidebar open: calendar, today, floors with rooms and avatar stacks. Click another room → «Leave Daily and join Design?». Collapsed (default in a call) — a thin rail: room icons with a people count; hover shows the name and who is inside." }) });
}
